import express from 'express'
import { MongoClient } from 'mongodb';
import 'dotenv/config'
import cors from 'cors';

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


//  http://localhost:8000
app.get("/", (req, res) => {
    res.send({ message: 'Server is running fine! (Step 1)' })
})


app.listen(PORT, () => {
    console.log(`Step 1 Server is running at ${PORT}`)
})