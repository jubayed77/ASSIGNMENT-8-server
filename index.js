import express from 'express'
import { MongoClient, ObjectId } from 'mongodb';
import 'dotenv/config'
import cors from 'cors';
import { createRemoteJWKSet, jwtDecrypt, jwtVerify } from 'jose';

const app = express()
const PORT = 8000;
app.use(cors());
app.use(express.json());

const client = new MongoClient(process.env.MONGODB_URI)

export async function connectToMongoDB() {
    try {
        await client.connect();
        console.log("You have successfully connected to MongoDB!");
        return client;
    } catch (err) {
        console.dir(err)
        throw err
    }
}

const mongoClient = await connectToMongoDB()

const db = mongoClient.db("BookLibrary")
const allBookcollection = db.collection('allBook')
const borrowCollection = db.collection('borrows')

const verifyApiToken = async (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
        return res.status(401).send({ msg: "Unauthorized!" });
    }

    const token = authHeader.split(" ")[1];

    if (!token) {
        return res.status(401).send({ msg: "Unauthorized!" });
    }


    const JWKS = createRemoteJWKSet(new URL("http://localhost:3000/api/auth/jwks"))

    const { payload } = await jwtVerify(token, JWKS)

    console.log(payload)
    next();

}



// new book add
// POST http://localhost:8000/add-book

app.post('/add-book', async (req, res) => {
    try {
        const data = req.body

        if (data.copiesLeft === undefined && data.copies !== undefined) {
            data.copiesLeft = Number(data.copies)
        }
        if (data.borrowed === undefined) {
            data.borrowed = 0
        }

        const result = await allBookcollection.insertOne(data)
        res.send(result)
    } catch (err) {
        console.dir(err)
        res.status(500).send({ message: 'Failed to add book' })
    }
})



// all book api
//  http://localhost:8000/all-books

app.get('/all-books', async (req, res) => {
    try {
        const all_book = await allBookcollection.find({}).sort({ _id: -1 }).toArray()
        res.send(all_book);
    } catch (err) {
        console.dir(err)
        res.status(500).send({ message: 'Failed to fetch books' })
    }
})



//  new arrivals 
// http://localhost:8000/new-arrivals

app.get('/new-arrivals', async (req, res) => {
    try {
        const newBooks = await allBookcollection.find({}).sort({ _id: -1 }).limit(6).toArray()
        res.send(newBooks)
    } catch (err) {
        console.dir(err)
        res.status(500).send({ message: 'Failed to fetch new arrivals' })
    }
})



// most popular books)
// http://localhost:8000/popular-books

app.get('/popular-books', async (req, res) => {
    try {
        const [books, borrowGroups] = await Promise.all([
            allBookcollection.find({}).toArray(),
            borrowCollection.aggregate([
                { $group: { _id: '$bookId', borrowCount: { $sum: 1 } } },
            ]).toArray(),
        ])


        const borrowCounts = new Map()
        for (const group of borrowGroups) {
            const bookId = String(group._id)
            borrowCounts.set(bookId, (borrowCounts.get(bookId) || 0) + group.borrowCount)
        }

        const popularBooks = books
            .map((book) => ({
                ...book,
                borrowCount: borrowCounts.get(String(book._id)) || 0,
            }))
            .sort((a, b) =>
                b.borrowCount - a.borrowCount ||
                (Number(b.borrowed) || 0) - (Number(a.borrowed) || 0) ||
                String(b._id).localeCompare(String(a._id))
            )
            .slice(0, 6)

        res.send(popularBooks)
    } catch (err) {
        console.dir(err)
        res.status(500).send({ message: 'Failed to fetch popular books' })
    }
})


// book delete api
//  http://localhost:8000/delete-book/:id

app.delete('/delete-book/:id', async (req, res) => {
    try {
        const { id } = req.params

        if (!ObjectId.isValid(id)) {
            return res.status(400).send({ message: 'Invalid book id' })
        }

        const result = await allBookcollection.deleteOne({ _id: new ObjectId(id) })

        if (result.deletedCount === 0) {
            return res.status(404).send({ message: 'Book not found' })
        }

        res.send({ message: 'Book deleted', id })
    } catch (err) {
        console.dir(err)
        res.status(500).send({ message: 'Failed to delete book' })
    }
})



// borrow book api
// POST http://localhost:8000/borrow-book

app.post('/borrow-book', async (req, res) => {
    try {
        const { bookId, userEmail, userName } = req.body

        if (!bookId || !userEmail) {
            return res.status(400).send({ message: 'bookId and userEmail required' })
        }

        if (!ObjectId.isValid(bookId)) {
            return res.status(400).send({ message: 'Invalid book id' })
        }

        const book = await allBookcollection.findOne({ _id: new ObjectId(bookId) })
        if (!book) return res.status(404).send({ message: 'Book not found' })

        const total = Number(book.copies ?? 0)
        const left = book.copiesLeft !== undefined && book.copiesLeft !== null
            ? Number(book.copiesLeft)
            : total

        if (!Number.isFinite(left) || left <= 0) {
            return res.status(400).send({ message: 'No copies left' })
        }

        const already = await borrowCollection.findOne({
            bookId: new ObjectId(bookId),
            userEmail,
            returned: false,
        })
        if (already) {
            return res.status(400).send({ message: 'You already borrowed this book' })
        }

        await allBookcollection.updateOne(
            { _id: new ObjectId(bookId) },
            { $set: { copiesLeft: left - 1 }, $inc: { borrowed: 1 } }
        )

        const result = await borrowCollection.insertOne({
            bookId: new ObjectId(bookId),
            bookTitle: book.title,
            userEmail,
            userName: userName || '',
            borrowedAt: new Date(),
            returned: false,
        })

        res.send({ success: true, borrowId: result.insertedId })
    } catch (err) {
        console.dir(err)
        res.status(500).send({ message: 'Borrow failed' })
    }
})



// borroe list
// http://localhost:8000/my-borrows

app.get('/my-borrows', async (req, res) => {
    try {
        const { email } = req.query

        if (!email) {
            return res.status(400).send({ message: 'email required' })
        }

        const list = await borrowCollection
            .find({ userEmail: email })
            .sort({ borrowedAt: -1 })
            .toArray()

        res.send(list)
    } catch (err) {
        console.dir(err)
        res.status(500).send({ message: 'Failed to fetch borrows' })
    }
})



// return book api 
//  http://localhost:8000/return-book

app.post('/return-book', async (req, res) => {
    try {
        const { borrowId } = req.body

        if (!borrowId || !ObjectId.isValid(borrowId)) {
            return res.status(400).send({ message: 'Invalid borrow id' })
        }

        const record = await borrowCollection.findOne({ _id: new ObjectId(borrowId) })
        if (!record) return res.status(404).send({ message: 'Borrow record not found' })
        if (record.returned) {
            return res.status(400).send({ message: 'Already returned' })
        }

        await borrowCollection.updateOne(
            { _id: new ObjectId(borrowId) },
            { $set: { returned: true, returnedAt: new Date() } }
        )

        const bookDoc = await allBookcollection.findOne({ _id: record.bookId })
        if (bookDoc) {
            const total = Number(bookDoc.copies ?? 0)
            const curLeft = bookDoc.copiesLeft !== undefined && bookDoc.copiesLeft !== null
                ? Number(bookDoc.copiesLeft)
                : total
            const curBorrowed = Number(bookDoc.borrowed ?? 0)

            await allBookcollection.updateOne(
                { _id: record.bookId },
                {
                    $set: {
                        copiesLeft: Math.min(curLeft + 1, total || curLeft + 1),
                        borrowed: Math.max(curBorrowed - 1, 0),
                    },
                }
            )
        }

        res.send({ success: true })
    } catch (err) {
        console.dir(err)
        res.status(500).send({ message: 'Return failed' })
    }
})




//  http://localhost:8000

app.get("/", (req, res) => {
    res.send({ message: 'Server is running fine!' })
})


app.listen(PORT, () => {
    console.log(`Server is running at ${PORT}`)
})